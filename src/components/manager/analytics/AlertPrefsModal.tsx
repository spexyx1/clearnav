import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { DEFAULT_PREFS, loadPrefs, savePrefs, type AlertPrefs } from '../../../lib/alerts';
import type { FundRef } from '../history/useFunds';
import { Button, Modal } from '../onboarding/ui';

const KINDS: { key: keyof Pick<AlertPrefs, 'notify_breach' | 'notify_approaching' | 'notify_escalated' | 'notify_cleared'>; label: string; hint: string }[] = [
  { key: 'notify_breach', label: 'New breaches', hint: 'A limit or guideline is broken.' },
  { key: 'notify_approaching', label: 'Approaching a limit', hint: 'A reading enters the early-warning zone.' },
  { key: 'notify_escalated', label: 'Escalations', hint: 'An open breach has gone too long without review.' },
  { key: 'notify_cleared', label: 'Back within limits', hint: 'A breach or warning has cleared.' },
];

const EMAIL: { key: AlertPrefs['email_mode']; label: string }[] = [
  { key: 'breaches', label: 'Breaches and escalations' },
  { key: 'all', label: 'Every alert' },
  { key: 'off', label: 'No emails' },
];

interface Props { tenantId: string; userId: string; funds: FundRef[]; onClose: () => void }

export default function AlertPrefsModal({ tenantId, userId, funds, onClose }: Props) {
  const [prefs, setPrefs] = useState<AlertPrefs>(DEFAULT_PREFS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    loadPrefs(tenantId, userId).then(setPrefs)
      .catch((e) => { console.error('prefs load failed', e); setError('Your alert settings could not be loaded.'); })
      .finally(() => setLoading(false));
  }, [tenantId, userId]);

  const set = (p: Partial<AlertPrefs>) => { setPrefs((x) => ({ ...x, ...p })); setSaved(false); };
  const toggleFund = (id: string) => set({ muted_funds: prefs.muted_funds.includes(id) ? prefs.muted_funds.filter((f) => f !== id) : [...prefs.muted_funds, id] });

  const save = async () => {
    setSaving(true); setError('');
    try { await savePrefs(tenantId, prefs); setSaved(true); }
    catch (e) { console.error('prefs save failed', e); setError('Your alert settings could not be saved. Please try again.'); }
    finally { setSaving(false); }
  };

  return (
    <Modal title="Alert settings" onClose={onClose}>
      {loading ? <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-slate-500" /></div> : (
        <>
          <p className="text-sm text-slate-400 leading-relaxed">Alerts are raised when a fund's figures are checked against its mandate after a new statement arrives. They go to owners, admins and anyone with access to the fund.</p>

          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-slate-300 mb-2">Tell me about</legend>
            {KINDS.map((k) => (
              <label key={k.key} className="flex items-start gap-3 rounded-lg border border-slate-800 px-3 py-2.5 hover:border-slate-700 cursor-pointer transition-colors">
                <input type="checkbox" checked={prefs[k.key]} onChange={(e) => set({ [k.key]: e.target.checked })} className="mt-0.5 accent-cyan-500" />
                <span><span className="block text-sm text-white">{k.label}</span><span className="block text-xs text-slate-500">{k.hint}</span></span>
              </label>
            ))}
          </fieldset>

          <fieldset>
            <legend className="text-xs font-medium text-slate-300 mb-2">Email me</legend>
            <div role="radiogroup" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {EMAIL.map((m) => (
                <button key={m.key} role="radio" aria-checked={prefs.email_mode === m.key} onClick={() => set({ email_mode: m.key })}
                  className={`rounded-lg border px-3 py-2 text-xs transition-colors ${prefs.email_mode === m.key ? 'border-cyan-500/60 bg-cyan-500/10 text-cyan-200' : 'border-slate-700 text-slate-400 hover:text-white'}`}>
                  {m.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-1.5">Emails go to the address you sign in with, straight away.</p>
          </fieldset>

          {funds.length > 1 && (
            <fieldset>
              <legend className="text-xs font-medium text-slate-300 mb-2">Funds</legend>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {funds.map((f) => (
                  <label key={f.id} className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
                    <input type="checkbox" checked={!prefs.muted_funds.includes(f.id)} onChange={() => toggleFund(f.id)} className="accent-cyan-500" />
                    {f.fund_name}
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {error && <p className="text-sm text-red-300">{error}</p>}
          <div className="flex items-center justify-end gap-2 pt-2">
            {saved && <span className="text-xs text-emerald-300 mr-auto">Saved</span>}
            <Button tone="quiet" onClick={onClose}>Close</Button>
            <Button onClick={save} loading={saving}>Save settings</Button>
          </div>
        </>
      )}
    </Modal>
  );
}
