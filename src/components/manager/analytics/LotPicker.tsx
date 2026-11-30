import { useState } from 'react';
import { supabase } from '../../../lib/supabase';
import { formatCurrency } from '../../../lib/format';
import { qty } from '../../../lib/analytics';
import { SOURCE_LABELS, type LotPick, type Sale } from '../../../lib/lots';
import { Button, Modal, Warning, day, input } from '../onboarding/ui';

interface Props {
  sale: Sale;
  picks: LotPick[];
  tenantId: string;
  fundId: string;
  currency: string;
  onClose: () => void;
  onSaved: (msg: string) => void;
}

const EPS = 1e-8;

export default function LotPicker({ sale, picks, tenantId, fundId, currency, onClose, onSaved }: Props) {
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(picks.map((p) => [p.lot_key, String(p.quantity)])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const parsed = sale.candidates.map((c) => {
    const raw = amounts[c.key]?.trim() ?? '';
    const n = raw === '' ? 0 : Number(raw);
    return { c, n, bad: !Number.isFinite(n) || n < 0 || n > c.quantity + EPS };
  });
  const total = parsed.reduce((s, p) => s + (Number.isFinite(p.n) ? p.n : 0), 0);
  const invalid = parsed.some((p) => p.bad) || total > sale.quantity + EPS;

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const wanted = new Map(parsed.filter((p) => p.n > EPS).map((p) => [p.c.key, p.n]));
      const existing = new Map(picks.map((p) => [p.lot_key, p]));
      const removeIds = picks.filter((p) => !wanted.has(p.lot_key)).map((p) => p.id!).filter(Boolean);
      const inserts = [...wanted].filter(([k]) => !existing.has(k)).map(([lot_key, quantity]) => ({
        tenant_id: tenantId, fund_id: fundId, symbol: sale.symbol, sale_key: sale.key, lot_key, quantity,
      }));
      const updates = [...wanted].filter(([k, q]) => existing.has(k) && Math.abs(existing.get(k)!.quantity - q) > EPS);
      if (inserts.length) {
        const { error: e } = await supabase.from('analytics_lot_picks').insert(inserts);
        if (e) throw e;
      }
      for (const [k, quantity] of updates) {
        const { error: e } = await supabase.from('analytics_lot_picks').update({ quantity }).eq('id', existing.get(k)!.id!);
        if (e) throw e;
      }
      if (removeIds.length) {
        const { error: e } = await supabase.from('analytics_lot_picks').delete().in('id', removeIds);
        if (e) throw e;
      }
      onSaved(`Lots chosen for the ${sale.symbol} sale on ${day(sale.date)}.`);
    } catch (e) {
      console.error('save lot picks failed', e);
      setError('Could not save your choice. Check you have permission to edit strategies and allocations, then try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`Choose lots: ${sale.symbol}, ${day(sale.date)}`} onClose={onClose}>
      <p className="text-sm text-slate-400 leading-relaxed">
        This {sale.short ? 'short cover' : 'sale'} closed <span className="text-white tabular-nums">{qty(sale.quantity)}</span>. Enter how much came out of each lot. Anything left unassigned uses first in, first out.
      </p>
      {!sale.candidates.length ? <Warning>No lots were open when this trade happened.</Warning> : (
        <div className="space-y-2">
          {parsed.map(({ c, bad }) => (
            <div key={c.key} className={`rounded-lg border px-3 py-2.5 transition-colors ${bad ? 'border-red-500/40 bg-red-500/5' : 'border-slate-700 bg-slate-800/30'}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-white">{day(c.opened)} <span className="text-xs text-slate-500">{SOURCE_LABELS[c.source]}</span></p>
                  <p className="text-xs text-slate-400 tabular-nums">{qty(c.quantity)} available at {formatCurrency(Math.abs(c.unitCost), currency, 2)} each</p>
                </div>
                <input inputMode="decimal" aria-label={`Quantity from lot opened ${c.opened}`} className={`${input} w-28 text-right tabular-nums`}
                  value={amounts[c.key] ?? ''} placeholder="0" onChange={(e) => setAmounts((a) => ({ ...a, [c.key]: e.target.value }))} />
              </div>
              <div className="flex justify-end gap-3 mt-1.5">
                <button onClick={() => setAmounts((a) => ({ ...a, [c.key]: String(Math.min(c.quantity, Math.max(0, sale.quantity - (total - (Number(a[c.key]) || 0))))) }))}
                  className="text-xs text-cyan-400 hover:text-cyan-300 transition-colors">Use as much as possible</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between text-sm">
        <span className="text-slate-400">Assigned</span>
        <span className={`tabular-nums ${total > sale.quantity + EPS ? 'text-red-300' : 'text-white'}`}>{qty(total)} of {qty(sale.quantity)}</span>
      </div>
      {invalid && <Warning>Each lot can only give what it holds, and the total cannot be more than the trade.</Warning>}
      {error && <p className="text-sm text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button tone="quiet" onClick={onClose}>Cancel</Button>
        <Button onClick={save} loading={saving} disabled={invalid}>Save choice</Button>
      </div>
    </Modal>
  );
}
