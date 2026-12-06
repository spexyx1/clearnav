import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, Gauge, Mail, Settings2, ShieldAlert, ShieldCheck, Siren } from 'lucide-react';
import { loadMyAlerts, markAlertsRead, type Alert, type AlertKind } from '../../../lib/alerts';
import type { FundRef } from '../history/useFunds';
import AlertPrefsModal from './AlertPrefsModal';

const ICON: Record<AlertKind, { icon: typeof Bell; cls: string }> = {
  breach: { icon: ShieldAlert, cls: 'text-red-400' },
  escalated: { icon: Siren, cls: 'text-red-400' },
  approaching: { icon: Gauge, cls: 'text-amber-400' },
  cleared: { icon: ShieldCheck, cls: 'text-emerald-400' },
};

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
};

interface Props { tenantId: string; userId: string; funds: FundRef[]; refreshKey: number; onOpenFund: (fundId: string) => void }

export default function AlertBell({ tenantId, userId, funds, refreshKey, onOpenFund }: Props) {
  const [open, setOpen] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try { setAlerts(await loadMyAlerts(tenantId, userId)); setError(''); }
    catch (e) { console.error('alerts load failed', e); setError('Alerts could not be loaded.'); }
  }, [tenantId, userId]);

  useEffect(() => { load(); }, [load, refreshKey]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const unread = alerts.filter((a) => !a.read_at).length;
  const fundName = (id: string) => funds.find((f) => f.id === id)?.fund_name ?? 'Fund';

  const read = async (ids: string[] | null) => {
    try {
      await markAlertsRead(ids);
      const now = new Date().toISOString();
      setAlerts((list) => list.map((a) => (ids === null || ids.includes(a.id) ? { ...a, read_at: a.read_at ?? now } : a)));
    } catch (e) { console.error('mark read failed', e); setError('Could not mark alerts as read.'); }
  };

  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-label={unread ? `${unread} unread mandate alerts` : 'Mandate alerts'} title="Mandate alerts"
        className={`relative p-2 rounded-lg transition ${open ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}>
        <Bell className="w-4 h-4" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-[10px] font-semibold text-white flex items-center justify-center ring-2 ring-slate-950 animate-fadeIn">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[min(92vw,380px)] z-40 rounded-xl border border-slate-700 bg-slate-900 shadow-2xl animate-fadeIn">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
            <div>
              <p className="text-sm font-medium text-white">Mandate alerts</p>
              <p className="text-xs text-slate-500">{unread ? `${unread} unread` : 'All caught up'}</p>
            </div>
            <div className="flex items-center gap-1">
              {unread > 0 && (
                <button onClick={() => read(null)} title="Mark all read" aria-label="Mark all read" className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors">
                  <CheckCheck className="w-4 h-4" />
                </button>
              )}
              <button onClick={() => { setPrefsOpen(true); setOpen(false); }} title="Alert settings" aria-label="Alert settings" className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors">
                <Settings2 className="w-4 h-4" />
              </button>
            </div>
          </div>
          {error && <p className="px-4 py-2 text-xs text-red-300">{error}</p>}
          {!alerts.length ? (
            <div className="px-4 py-10 text-center">
              <Bell className="w-6 h-6 text-slate-600 mx-auto" />
              <p className="text-sm text-slate-400 mt-2">No alerts yet</p>
              <p className="text-xs text-slate-500 mt-1">You will be told here when a fund breaches, nears a limit or comes back within it.</p>
            </div>
          ) : (
            <ul className="max-h-[60vh] overflow-y-auto divide-y divide-slate-800/70">
              {alerts.map((a) => {
                const { icon: Icon, cls } = ICON[a.kind];
                return (
                  <li key={a.id}>
                    <button onClick={() => { if (!a.read_at) read([a.id]); onOpenFund(a.fund_id); setOpen(false); }}
                      className={`w-full text-left px-4 py-3 flex gap-3 hover:bg-slate-800/50 transition-colors ${a.read_at ? '' : 'bg-cyan-500/[0.04]'}`}>
                      <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${cls}`} />
                      <span className="flex-1 min-w-0">
                        <span className={`block text-sm truncate ${a.read_at ? 'text-slate-300' : 'text-white font-medium'}`}>{a.title}</span>
                        <span className="block text-xs text-slate-400 mt-0.5 line-clamp-2">{a.body}</span>
                        <span className="flex items-center gap-2 text-[11px] text-slate-500 mt-1">
                          {ago(a.created_at)} · {fundName(a.fund_id)}
                          {a.email_status === 'sent' && <span className="inline-flex items-center gap-0.5"><Mail className="w-3 h-3" />emailed</span>}
                        </span>
                      </span>
                      {!a.read_at && <span className="w-2 h-2 rounded-full bg-cyan-400 mt-1.5 shrink-0" aria-hidden />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {prefsOpen && <AlertPrefsModal tenantId={tenantId} userId={userId} funds={funds} onClose={() => setPrefsOpen(false)} />}
    </div>
  );
}
