import { useMemo, useState } from 'react';
import { AlertOctagon, BellRing, CheckCircle2, HelpCircle } from 'lucide-react';
import { STATUS_LABELS, ESCALATE_DAYS, conditionText, fmtMetric, setBreachStatus, type RegisterEntry, type RegisterStatus, type Result } from '../../../lib/rules';
import { Stat } from '../history/useFunds';
import { Button, Empty, Field, Modal, Pill, Section, day, input, today } from '../onboarding/ui';

interface Props {
  entries: RegisterEntry[]; unknown: Result[]; tenantId: string; fundId: string; asOf: string; provisional: boolean;
  canReview: boolean; canException: boolean; names: Record<string, string>; onChanged: (msg: string) => void;
}

type Filter = 'open' | 'exception' | 'cleared' | 'resolved' | 'unknown';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'open', label: 'Open breaches' },
  { id: 'exception', label: 'Approved exceptions' },
  { id: 'cleared', label: 'No longer breaching' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'unknown', label: 'Could not check' },
];
const TONE: Record<RegisterStatus, 'red' | 'amber' | 'cyan' | 'green' | 'slate'> = { new: 'red', acknowledged: 'amber', investigating: 'cyan', approved_exception: 'slate', resolved: 'green' };

const filterOf = (e: RegisterEntry): Filter =>
  e.flag === 'cleared' ? 'cleared' : e.status === 'resolved' ? 'resolved' : e.status === 'approved_exception' ? 'exception' : 'open';

export default function BreachRegister({ entries, unknown, tenantId, fundId, asOf, provisional, canReview, canException, names, onChanged }: Props) {
  const counts = useMemo(() => {
    const c = { open: 0, exception: 0, cleared: 0, resolved: 0, unknown: unknown.length } as Record<Filter, number>;
    for (const e of entries) c[filterOf(e)] += 1;
    return c;
  }, [entries, unknown]);
  const [filter, setFilter] = useState<Filter>('open');
  const [acting, setActing] = useState<RegisterEntry | null>(null);
  const shown = entries.filter((e) => filterOf(e) === filter).sort((a, b) => Number(b.escalated) - Number(a.escalated) || (a.result?.rule.severity === 'breach' ? -1 : 1));
  const escalated = entries.filter((e) => e.escalated).length;
  const hardOpen = entries.filter((e) => filterOf(e) === 'open' && e.result?.rule.severity === 'breach').length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat icon={AlertOctagon} label="Open breaches" value={String(hardOpen)} note={`${counts.open - hardOpen} warning${counts.open - hardOpen === 1 ? '' : 's'} as well`} warn={hardOpen > 0} />
        <Stat icon={BellRing} label="Escalated" value={String(escalated)} note={`New over ${ESCALATE_DAYS.new} days, acknowledged over ${ESCALATE_DAYS.acknowledged}, investigating over ${ESCALATE_DAYS.investigating}`} warn={escalated > 0} />
        <Stat icon={CheckCircle2} label="Approved exceptions" value={String(counts.exception)} note="Still breaching, accepted until a date" />
        <Stat icon={HelpCircle} label="Could not check" value={String(counts.unknown)} note="Missing figures, so status is unknown" warn={counts.unknown > 0} />
      </div>

      <Section title="Breach register" hint={`Checked against holdings at ${day(asOf)}.${provisional ? ' That month is held for review, so results are provisional.' : ''} A breach stays on the register while it is happening, even when an exception is approved. Every status change needs a note and is kept in the change history.`}>
        <div className="px-5 pb-3 flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button key={f.id} onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 rounded-lg text-xs transition-colors ${filter === f.id ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/30' : 'text-slate-400 border border-transparent hover:text-white hover:bg-slate-800'}`}>
              {f.label} <span className="ml-1 text-slate-500 tabular-nums">{counts[f.id]}</span>
            </button>
          ))}
        </div>
        {!canReview && counts.open > 0 && <p className="px-5 pb-3 text-xs text-slate-400">Changing a breach's status needs "Edit rules" or "Approve exceptions".</p>}
        {filter === 'unknown' ? (
          !unknown.length ? <div className="px-5 pb-5"><Empty>Every rule could be checked.</Empty></div> : (
            <div className="divide-y divide-slate-800/60 border-t border-slate-700/60">
              {unknown.map((r) => (
                <div key={r.key} className="px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-white">{r.rule.name}</span>
                    <span className="text-xs text-slate-500">{r.subjectLabel}</span>
                    <Pill tone="amber">Unknown</Pill>
                  </div>
                  <Checks result={r} />
                  <p className="text-xs text-slate-500 mt-1">A figure needed for this rule is missing, usually because the fund value is nil or a share class has no statement. It is not treated as passing.</p>
                </div>
              ))}
            </div>
          )
        ) : !shown.length ? (
          <div className="px-5 pb-5"><Empty>{filter === 'open' ? 'No open breaches. Every rule that could be checked is within its limit.' : 'Nothing here.'}</Empty></div>
        ) : (
          <div className="divide-y divide-slate-800/60 border-t border-slate-700/60">
            {shown.map((e) => {
              const r = e.review;
              return (
                <div key={e.key} className="px-5 py-3 flex flex-col sm:flex-row sm:items-start gap-3 hover:bg-slate-800/20 transition-colors">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-white">{e.result?.rule.name ?? 'Rule no longer live'}</span>
                      <span className="text-xs text-slate-500">{e.result?.subjectLabel ?? e.key.split('|').slice(1).join('|')}</span>
                      {e.result && <Pill tone={e.result.rule.severity === 'breach' ? 'red' : 'amber'}>{e.result.rule.severity === 'breach' ? 'Breach' : 'Warning'}</Pill>}
                      <Pill tone={TONE[e.status]}>{STATUS_LABELS[e.status]}</Pill>
                      {e.escalated && <Pill tone="red">Escalated</Pill>}
                      {e.flag === 'recurred' && <Pill tone="amber" title="It was marked resolved but is breaching again">Breaching again</Pill>}
                      {e.flag === 'expired' && <Pill tone="amber" title="The approved exception has ended">Exception ended</Pill>}
                      {e.flag === 'expiring' && <Pill tone="amber">Exception ends {day(r?.exception_until)}</Pill>}
                    </div>
                    {e.result && e.flag !== 'cleared' && <Checks result={e.result} />}
                    {e.flag === 'cleared' && <p className="text-sm text-slate-400 mt-1">This is within its limit now. Mark it resolved to close it.</p>}
                    {r && (
                      <p className="text-xs text-slate-500 mt-1">
                        {STATUS_LABELS[r.status]}{r.exception_until ? ` until ${day(r.exception_until)}` : ''}: "{r.note}" by {names[r.updated_by] ?? 'a team member'}, {day(r.updated_at)}
                      </p>
                    )}
                  </div>
                  {(canReview || canException) && (
                    <div className="shrink-0"><Button tone="quiet" onClick={() => setActing(e)}>Change status</Button></div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {acting && (
        <StatusModal entry={acting} canReview={canReview} canException={canException} onClose={() => setActing(null)}
          onSave={async (status, note, until) => {
            await setBreachStatus(tenantId, fundId, acting.key, status, note, until);
            setActing(null);
            onChanged(status === 'approved_exception' ? `Exception approved until ${day(until)}. The breach stays on the register until then.` : `Status changed to ${STATUS_LABELS[status]}.`);
          }} />
      )}
    </div>
  );
}

function Checks({ result }: { result: Result }) {
  return (
    <ul className="mt-1 space-y-0.5">
      {result.checks.map((c, i) => (
        <li key={i} className="text-sm text-slate-400">
          <span className={c.met ? 'text-red-300' : c.met == null ? 'text-amber-300' : 'text-slate-300'}>{fmtMetric(c.metric, c.value)}</span>
          <span className="text-slate-500"> where the rule is {conditionText({ metric: c.metric, op: c.op, value: c.threshold })}</span>
        </li>
      ))}
    </ul>
  );
}

function StatusModal({ entry, canReview, canException, onClose, onSave }: {
  entry: RegisterEntry; canReview: boolean; canException: boolean; onClose: () => void;
  onSave: (status: RegisterStatus, note: string, until: string | null) => Promise<void>;
}) {
  const options = (Object.keys(STATUS_LABELS) as RegisterStatus[]).filter((s) =>
    s === 'approved_exception' ? canException && entry.flag !== 'cleared' : s === 'new' ? !!entry.review : canReview || canException);
  const [status, setStatus] = useState<RegisterStatus>(entry.flag === 'cleared' && options.includes('resolved') ? 'resolved' : options.find((s) => s !== entry.status && s !== 'new') ?? options[0]);
  const [note, setNote] = useState('');
  const [until, setUntil] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const t = today();
  const max = new Date(Date.now() + 366 * 86_400_000).toISOString().slice(0, 10);
  const needsDate = status === 'approved_exception';
  const valid = note.trim().length >= 3 && (!needsDate || (until > t && until <= max));
  const save = async () => {
    setSaving(true);
    setError('');
    try { await onSave(status, note.trim(), needsDate ? until : null); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save. Please try again.'); setSaving(false); }
  };
  return (
    <Modal title="Change breach status" onClose={onClose}>
      <div className="rounded-lg border border-slate-700 bg-slate-900/50 px-4 py-3">
        <p className="text-sm text-white">{entry.result?.rule.name ?? 'Rule'} <span className="text-slate-500 ml-1">{entry.result?.subjectLabel}</span></p>
        {entry.result && <Checks result={entry.result} />}
      </div>
      <Field label="New status" hint={status === 'new' ? 'Clears the review so it shows as New again.' : status === 'approved_exception' ? 'Accepts the breach until a date. It still shows on the register and comes back as New when the date passes.' : undefined}>
        <select className={input} value={status} onChange={(e) => setStatus(e.target.value as RegisterStatus)}>
          {options.map((s) => <option key={s} value={s}>{s === 'new' ? 'New (reopen)' : STATUS_LABELS[s]}</option>)}
        </select>
      </Field>
      {needsDate && (
        <Field label="Exception ends on" hint="Up to one year from today.">
          <input type="date" className={input} min={t} max={max} value={until} onChange={(e) => setUntil(e.target.value)} />
        </Field>
      )}
      <Field label="Note" hint="Required. Say what was found or why the status is changing.">
        <textarea className={`${input} min-h-[96px]`} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {error && <p className="text-sm text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button tone="quiet" onClick={onClose}>Cancel</Button>
        <Button onClick={save} loading={saving} disabled={!valid}>Save</Button>
      </div>
    </Modal>
  );
}
