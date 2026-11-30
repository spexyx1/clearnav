import { useMemo, useState } from 'react';
import { supabase } from '../../../lib/supabase';
import {
  INVESTMENT_TYPES, QTY_EPSILON, RISK_LEVELS, qty,
  type Allocation, type FundHolding, type Grouping, type Strategy,
} from '../../../lib/analytics';
import { Button, Field, Modal, Warning, input } from '../onboarding/ui';

interface Props {
  tenantId: string; fundId: string; symbol: string; holding: FundHolding | undefined;
  strategies: Strategy[]; allocations: Allocation[]; grouping: Grouping | undefined;
  onClose: () => void; onSaved: (msg: string) => void;
}

export default function AllocationEditor({ tenantId, fundId, symbol, holding, strategies, allocations, grouping, onClose, onSaved }: Props) {
  const held = Math.abs(holding?.quantity ?? 0);
  const active = strategies.filter((s) => s.status === 'active' || allocations.some((a) => a.strategy_id === s.id));
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(active.map((s) => [s.id, String(allocations.find((a) => a.strategy_id === s.id)?.quantity ?? '')])));
  const [risk, setRisk] = useState<Grouping['risk_level']>(grouping?.risk_level ?? 'Unrated');
  const [type, setType] = useState<string>(grouping?.investment_type ?? '');
  const [assetClass, setAssetClass] = useState(grouping?.asset_class ?? holding?.assetCategory ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const parsed = useMemo(() => Object.fromEntries(Object.entries(amounts).map(([k, v]) => [k, v.trim() === '' ? 0 : Number(v)])), [amounts]);
  const invalid = Object.values(parsed).some((v) => !Number.isFinite(v) || v < 0);
  const total = Object.values(parsed).reduce((t, v) => t + (Number.isFinite(v) ? v : 0), 0);
  const remaining = held - total;
  const over = remaining < -QTY_EPSILON;

  const fillRest = (id: string) => setAmounts((a) => ({ ...a, [id]: String(+((parsed[id] || 0) + Math.max(remaining, 0)).toFixed(10)) }));

  async function save() {
    setBusy(true);
    setError('');
    try {
      for (const s of active) {
        const v = parsed[s.id] || 0;
        const cur = allocations.find((a) => a.strategy_id === s.id);
        const r = cur
          ? v === 0 ? await supabase.from('holding_strategy_allocations').delete().eq('id', cur.id)
            : Math.abs(cur.quantity - v) > QTY_EPSILON ? await supabase.from('holding_strategy_allocations').update({ quantity: v }).eq('id', cur.id) : null
          : v > 0 ? await supabase.from('holding_strategy_allocations').insert({ tenant_id: tenantId, fund_id: fundId, symbol, strategy_id: s.id, quantity: v }) : null;
        if (r?.error) throw r.error;
      }
      const tags = { asset_class: assetClass.trim() || null, risk_level: risk, investment_type: type || null };
      const g = grouping
        ? await supabase.from('holding_groupings').update(tags).eq('id', grouping.id)
        : await supabase.from('holding_groupings').insert({ tenant_id: tenantId, fund_id: fundId, symbol, ...tags });
      if (g.error) throw g.error;
      onSaved(`Saved strategy split and tags for ${symbol}.`);
    } catch (e) {
      console.error('allocation save failed', e);
      setError('Some changes were not saved. You may not have permission to edit allocations for this fund.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Split ${symbol} across strategies`} onClose={onClose}>
      <div className="grid grid-cols-3 gap-3 text-center">
        {[['Held', held], ['Allocated', total], ['Unallocated', remaining]].map(([l, v]) => (
          <div key={l as string} className="rounded-lg border border-slate-700 bg-slate-800/40 py-3">
            <p className="text-[11px] uppercase tracking-wider text-slate-500">{l}</p>
            <p className={`text-lg tabular-nums mt-1 ${l === 'Unallocated' && over ? 'text-red-300' : 'text-white'}`}>{qty(v as number)}</p>
          </div>
        ))}
      </div>
      {!holding && <Warning>{symbol} is no longer held in the latest month. Clear its quantities to remove it.</Warning>}
      {holding && holding.quantity < 0 && <Warning>This is a short position. Enter quantities as positive numbers.</Warning>}

      <div className="space-y-2">
        {active.map((s) => (
          <div key={s.id} className="flex items-center gap-2">
            <span className={`flex-1 text-sm ${s.status === 'archived' ? 'text-slate-500' : 'text-slate-200'}`}>{s.name}{s.status === 'archived' ? ' (archived)' : ''}</span>
            <input type="number" min={0} step="any" value={amounts[s.id] ?? ''} onChange={(e) => setAmounts((a) => ({ ...a, [s.id]: e.target.value }))}
              className={`${input} w-36 text-right tabular-nums`} placeholder="0" aria-label={`Quantity for ${s.name}`} />
            <Button tone="quiet" onClick={() => fillRest(s.id)} disabled={remaining <= QTY_EPSILON} title="Put the unallocated quantity here">Rest</Button>
          </div>
        ))}
      </div>
      {over && <Warning>You have allocated more than the fund holds. Reduce a strategy by {qty(-remaining)}.</Warning>}
      {invalid && <Warning>Quantities must be zero or more.</Warning>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-800">
        <Field label="Asset class">
          <input className={input} maxLength={60} value={assetClass} onChange={(e) => setAssetClass(e.target.value)} placeholder="e.g. Equity" />
        </Field>
        <Field label="Risk level">
          <select className={input} value={risk} onChange={(e) => setRisk(e.target.value as Grouping['risk_level'])}>
            {RISK_LEVELS.map((r) => <option key={r}>{r}</option>)}
          </select>
        </Field>
        <Field label="Investment type">
          <select className={input} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Not set</option>
            {INVESTMENT_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </Field>
      </div>
      {error && <Warning>{error}</Warning>}
      <div className="flex justify-end gap-2">
        <Button tone="quiet" onClick={onClose}>Cancel</Button>
        <Button onClick={save} disabled={over || invalid} loading={busy}>Save</Button>
      </div>
    </Modal>
  );
}
