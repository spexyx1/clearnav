import { useEffect, useState } from 'react';
import { Archive, ArchiveRestore, Plus, Save } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import type { Settings, Strategy } from '../../../lib/analytics';
import { Button, Field, Pill, Section, Warning, input } from '../onboarding/ui';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

interface Props {
  tenantId: string; fundId: string; settings: Settings; strategies: Strategy[];
  canEditSettings: boolean; canEditStrategies: boolean; onChanged: (msg: string) => void;
}

export default function SettingsTab({ tenantId, fundId, settings, strategies, canEditSettings, canEditStrategies, onChanged }: Props) {
  const [form, setForm] = useState(settings);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const [targets, setTargets] = useState<Record<string, string>>({});

  useEffect(() => { setForm(settings); }, [settings]);
  useEffect(() => { setTargets(Object.fromEntries(strategies.map((s) => [s.id, s.target_weight_pct === null ? '' : String(s.target_weight_pct)]))); }, [strategies]);

  const dirty = JSON.stringify(form) !== JSON.stringify(settings);
  const limitsValid = form.borrowing_limit_pct > 0 && form.borrowing_limit_pct <= 100 && form.concentration_limit_pct > 0 && form.concentration_limit_pct <= 100
    && Number.isFinite(form.risk_free_rate_pct) && form.risk_free_rate_pct >= 0 && form.risk_free_rate_pct <= 25
    && form.warn_at_pct >= 50 && form.warn_at_pct <= 99;
  const active = strategies.filter((s) => s.status === 'active');
  const targetSum = active.reduce((t, s) => t + (Number(targets[s.id]) || 0), 0);

  async function act(key: string, fn: () => PromiseLike<{ error: unknown }>, ok: string) {
    setBusy(key);
    setError('');
    const { error: e } = await fn();
    setBusy(null);
    if (e) { console.error('analytics settings change failed', e); setError('That change was not saved. Please check the values and try again.'); return false; }
    onChanged(ok);
    return true;
  }

  const saveSettings = () => act('settings', () => supabase.from('analytics_settings').update({
    base_currency: form.base_currency.toUpperCase(), fiscal_year_start_month: form.fiscal_year_start_month, lot_method: form.lot_method,
    borrowing_limit_pct: form.borrowing_limit_pct, concentration_limit_pct: form.concentration_limit_pct, four_eyes: form.four_eyes,
    benchmark_symbol: form.benchmark_symbol?.trim() || null, risk_free_rate_pct: form.risk_free_rate_pct,
    borrowing_measure: form.borrowing_measure, warn_at_pct: form.warn_at_pct,
  }).eq('id', settings.id), 'Analytics settings saved.');

  const addStrategy = () => {
    const name = newName.trim();
    if (!name) return;
    if (strategies.some((s) => s.name.toLowerCase() === name.toLowerCase())) { setError('A strategy with that name already exists.'); return; }
    act('add', () => supabase.from('analytics_strategies').insert({ tenant_id: tenantId, fund_id: fundId, name, sort_order: strategies.length + 1 }), `Added the ${name} strategy.`)
      .then((saved) => { if (saved) setNewName(''); });
  };

  const saveTarget = (s: Strategy) => {
    const raw = targets[s.id]?.trim() ?? '';
    const v = raw === '' ? null : Number(raw);
    if (v !== null && (!Number.isFinite(v) || v < 0 || v > 100)) { setError('Target weights must be between 0 and 100%.'); return; }
    if (v === s.target_weight_pct) return;
    act(`t-${s.id}`, () => supabase.from('analytics_strategies').update({ target_weight_pct: v }).eq('id', s.id), `Target for ${s.name} updated.`);
  };

  const toggleArchive = (s: Strategy) => act(`a-${s.id}`, () => supabase.from('analytics_strategies').update({ status: s.status === 'active' ? 'archived' : 'active' }).eq('id', s.id),
    `${s.name} ${s.status === 'active' ? 'archived' : 'restored'}.`);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-4">
      {error && <Warning>{error}</Warning>}

      <Section title="Fund analytics settings" hint={canEditSettings ? 'These defaults drive every calculation and rule check for this fund.' : 'Only the fund owner or an admin can change these.'}
        action={canEditSettings && <Button onClick={saveSettings} disabled={!dirty || !limitsValid} loading={busy === 'settings'}><Save className="w-3.5 h-3.5" />Save settings</Button>}>
        <fieldset disabled={!canEditSettings} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 px-5 pb-5 disabled:opacity-70">
          <Field label="Reporting currency" hint="Three-letter code, e.g. AUD">
            <input className={input} maxLength={3} value={form.base_currency} onChange={(e) => set('base_currency', e.target.value.toUpperCase())} />
          </Field>
          <Field label="Financial year starts in">
            <select className={input} value={form.fiscal_year_start_month} onChange={(e) => set('fiscal_year_start_month', Number(e.target.value))}>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          </Field>
          <Field label="Cost method for sales" hint="Which purchase a sale is matched against">
            <select className={input} value={form.lot_method} onChange={(e) => set('lot_method', e.target.value as Settings['lot_method'])}>
              <option value="FIFO">First in, first out</option>
              <option value="FILO">First in, last out</option>
              <option value="SPECIFIC">Pick the exact purchase</option>
            </select>
          </Field>
          <Field label="Borrowing limit (% of fund value)" hint="Loan balance above this is a breach">
            <input type="number" step="0.01" min={0} max={100} className={input} value={form.borrowing_limit_pct} onChange={(e) => set('borrowing_limit_pct', Number(e.target.value))} />
          </Field>
          <Field label="Borrowing limit applies to" hint="Which borrowing measure the fund's mandate is written against">
            <select className={input} value={form.borrowing_measure} onChange={(e) => set('borrowing_measure', e.target.value as Settings['borrowing_measure'])}>
              <option value="both">Net value and total assets</option>
              <option value="nlv">Net value only</option>
              <option value="aum">Total assets only</option>
            </select>
          </Field>
          <Field label="Early warning at (% of a limit)" hint="Readings this close to a limit show as Approaching">
            <input type="number" step="1" min={50} max={99} className={input} value={form.warn_at_pct} onChange={(e) => set('warn_at_pct', Number(e.target.value))} />
          </Field>
          <Field label="Concentration limit per holding (%)" hint="Breach only when strictly above this, per strategy">
            <input type="number" step="0.01" min={0} max={100} className={input} value={form.concentration_limit_pct} onChange={(e) => set('concentration_limit_pct', Number(e.target.value))} />
          </Field>
          <Field label="Benchmark" hint="Yahoo Finance ticker, e.g. ^AXJO (ASX 200), ^GSPC (S&P 500) or SPY">
            <input className={input} maxLength={20} value={form.benchmark_symbol ?? ''} onChange={(e) => set('benchmark_symbol', e.target.value.toUpperCase())} placeholder="Not set" />
          </Field>
          <Field label="Cash rate for risk ratios (% a year)" hint="Hurdle for Sharpe and Sortino, e.g. the RBA cash rate">
            <input type="number" step="0.01" min={0} max={25} className={input} value={form.risk_free_rate_pct} onChange={(e) => set('risk_free_rate_pct', Number(e.target.value))} />
          </Field>
          <label className="sm:col-span-2 lg:col-span-3 flex items-start gap-3 rounded-lg border border-slate-700 p-4 cursor-pointer hover:border-slate-600 transition-colors">
            <input type="checkbox" className="mt-1 accent-cyan-500" checked={form.four_eyes} onChange={(e) => set('four_eyes', e.target.checked)} />
            <span>
              <span className="block text-sm text-white">Require a second person to approve</span>
              <span className="block text-xs text-slate-400 mt-0.5">When on, rule changes, limit changes and exceptions need approval from someone other than the person who made them.</span>
            </span>
          </label>
          {!limitsValid && <div className="sm:col-span-2 lg:col-span-3"><Warning>Limits must be above 0% and no more than 100%, the cash rate between 0% and 25%, and the early warning between 50% and 99%.</Warning></div>}
        </fieldset>
      </Section>

      <Section title="Strategies" hint="Each holding's quantity can be split across these. Targets are optional and are compared against actual weights."
        action={<Pill tone={Math.abs(targetSum - 100) < 0.0001 || targetSum === 0 ? 'green' : 'amber'}>Targets total {targetSum.toFixed(2)}%</Pill>}>
        <ul className="divide-y divide-slate-800/70">
          {strategies.map((s) => (
            <li key={s.id} className={`flex flex-col sm:flex-row sm:items-center gap-3 px-5 py-3 ${s.status === 'archived' ? 'opacity-50' : ''}`}>
              <div className="flex-1 min-w-0">
                <p className="text-sm text-white">{s.name}</p>
                <p className="text-xs text-slate-500">{s.is_default ? 'Standard strategy' : 'Custom strategy'}{s.status === 'archived' ? ' · archived' : ''}</p>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative w-28">
                  <input type="number" min={0} max={100} step="0.01" disabled={!canEditStrategies || s.status === 'archived'} value={targets[s.id] ?? ''}
                    onChange={(e) => setTargets((t) => ({ ...t, [s.id]: e.target.value }))} onBlur={() => saveTarget(s)}
                    placeholder="Target" className={`${input} pr-7 text-right`} aria-label={`Target weight for ${s.name}`} />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">%</span>
                </div>
                {canEditStrategies && (
                  <Button tone="quiet" onClick={() => toggleArchive(s)} loading={busy === `a-${s.id}`} title={s.status === 'active' ? 'Archive' : 'Restore'}>
                    {s.status === 'active' ? <Archive className="w-3.5 h-3.5" /> : <ArchiveRestore className="w-3.5 h-3.5" />}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
        {canEditStrategies && (
          <div className="flex gap-2 px-5 py-4 border-t border-slate-800/70">
            <input className={input} value={newName} maxLength={80} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addStrategy()} placeholder="New strategy name" />
            <Button onClick={addStrategy} disabled={!newName.trim()} loading={busy === 'add'}><Plus className="w-3.5 h-3.5" />Add</Button>
          </div>
        )}
      </Section>
    </div>
  );
}
