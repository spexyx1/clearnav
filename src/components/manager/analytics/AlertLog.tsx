import { useEffect, useMemo, useState } from 'react';
import { Gauge, Mail, MailX, ShieldAlert, ShieldCheck, Siren } from 'lucide-react';
import { loadFundAlertLog, type Alert, type AlertKind } from '../../../lib/alerts';
import { Empty, Pill, Section, day } from '../onboarding/ui';

const KIND: Record<AlertKind, { label: string; tone: 'red' | 'amber' | 'green'; icon: typeof Gauge }> = {
  breach: { label: 'Breach', tone: 'red', icon: ShieldAlert },
  escalated: { label: 'Escalated', tone: 'red', icon: Siren },
  approaching: { label: 'Approaching', tone: 'amber', icon: Gauge },
  cleared: { label: 'Cleared', tone: 'green', icon: ShieldCheck },
};

const EMAIL: Record<Alert['email_status'], string> = { pending: 'Email queued', sending: 'Sending', sent: 'Emailed', skipped: 'In app only', failed: 'Email failed' };

interface Props { fundId: string; userId: string; isAdmin: boolean; names: Record<string, string>; refreshKey: number }

export default function AlertLog({ fundId, userId, isAdmin, names, refreshKey }: Props) {
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    loadFundAlertLog(fundId).then((a) => { if (live) { setAlerts(a); setError(''); } })
      .catch((e) => { console.error('alert log failed', e); if (live) setError('The alert log could not be loaded.'); });
    return () => { live = false; };
  }, [fundId, refreshKey]);

  const grouped = useMemo(() => {
    const m = new Map<string, { first: Alert; people: Alert[] }>();
    for (const a of alerts ?? []) {
      const k = `${a.kind}|${a.title}|${a.body}|${a.as_of}`;
      const g = m.get(k);
      if (g) g.people.push(a); else m.set(k, { first: a, people: [a] });
    }
    return [...m.values()];
  }, [alerts]);

  return (
    <Section title="Alert log" hint={isAdmin
      ? 'Every mandate alert raised for this fund, who it went to and whether it was emailed. Alerts are kept permanently.'
      : 'Mandate alerts for this fund that were sent to you. Owners and admins see alerts sent to everyone.'}>
      {error ? <p className="px-5 pb-5 text-sm text-red-300">{error}</p>
        : alerts === null ? <Empty>Loading...</Empty>
        : !grouped.length ? <Empty>No alerts have been raised for this fund yet.</Empty> : (
          <ul className="divide-y divide-slate-800/60 border-t border-slate-700/60">
            {grouped.map(({ first, people }) => {
              const k = KIND[first.kind];
              const failed = people.filter((p) => p.email_status === 'failed').length;
              return (
                <li key={first.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-start gap-3">
                  <k.icon className={`w-4 h-4 mt-0.5 shrink-0 ${k.tone === 'red' ? 'text-red-400' : k.tone === 'amber' ? 'text-amber-400' : 'text-emerald-400'}`} />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-white">{first.title}</span>
                      <Pill tone={k.tone}>{k.label}</Pill>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">{first.body}</p>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1.5 text-[11px] text-slate-500">
                      {people.map((p) => (
                        <span key={p.id} className="inline-flex items-center gap-1">
                          {p.email_status === 'failed' ? <MailX className="w-3 h-3 text-red-400" /> : p.email_status === 'sent' ? <Mail className="w-3 h-3" /> : null}
                          {p.user_id === userId ? 'You' : names[p.user_id] ?? 'Team member'}: {EMAIL[p.email_status]}{p.read_at ? ', read' : ''}
                        </span>
                      ))}
                    </div>
                    {failed > 0 && <p className="text-[11px] text-red-300 mt-1">{failed === 1 ? 'One email' : `${failed} emails`} could not be delivered. The alert still shows in the bell.</p>}
                  </div>
                  <span className="text-xs text-slate-500 whitespace-nowrap">{day(first.created_at)}</span>
                </li>
              );
            })}
          </ul>
        )}
    </Section>
  );
}
