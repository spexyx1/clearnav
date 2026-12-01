import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import { KIND_LABELS, reopenReview, saveReview, statusOf, type Issue, type IssueStatus, type Review } from '../../../lib/dataQuality';
import { Stat } from '../history/useFunds';
import { Button, Empty, Field, Modal, Pill, Section, day, input } from '../onboarding/ui';

interface Props {
  issues: Issue[]; reviews: Review[]; tenantId: string; fundId: string; canApprove: boolean;
  names: Record<string, string>; onChanged: (msg: string) => void;
}

type Filter = 'open' | 'released' | 'confirmed' | 'notice';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'open', label: 'Held, needs review' },
  { id: 'confirmed', label: 'Confirmed wrong' },
  { id: 'released', label: 'Released' },
  { id: 'notice', label: 'Notices' },
];
const TONE: Record<IssueStatus, 'amber' | 'red' | 'green' | 'slate'> = { open: 'amber', confirmed: 'red', released: 'green', notice: 'slate' };
const STATUS_TEXT: Record<IssueStatus, string> = { open: 'Held', confirmed: 'Confirmed wrong', released: 'Released', notice: 'Notice' };

export default function DataChecksTab({ issues, reviews, tenantId, fundId, canApprove, names, onChanged }: Props) {
  const byKey = useMemo(() => new Map(reviews.map((r) => [r.issue_key, r])), [reviews]);
  const withStatus = useMemo(() => issues.map((i) => ({ issue: i, status: statusOf(i, byKey) })), [issues, byKey]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, withStatus.filter((x) => x.status === f.id).length])) as Record<Filter, number>, [withStatus]);
  const [filter, setFilter] = useState<Filter>(counts.open ? 'open' : 'released');
  const [acting, setActing] = useState<{ issue: Issue; decision: Review['decision'] } | null>(null);
  const [error, setError] = useState('');
  const heldMonths = new Set(withStatus.filter((x) => x.status === 'open' || x.status === 'confirmed').map((x) => x.issue.month));
  const shown = withStatus.filter((x) => x.status === filter);

  const reopen = async (r: Review) => {
    setError('');
    try { await reopenReview(r.id); onChanged('The check is open again and its month is held for review.'); }
    catch (e) { console.error('reopen review failed', e); setError('Could not reopen the check. Please try again.'); }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat icon={ShieldAlert} label="Months held" value={String(heldMonths.size)} note={heldMonths.size ? 'Shown as provisional' : 'None'} warn={heldMonths.size > 0} />
        <Stat icon={AlertTriangle} label="Needs review" value={String(counts.open)} note="Failed checks not yet decided" warn={counts.open > 0} />
        <Stat icon={CheckCircle2} label="Released" value={String(counts.released)} note="Accepted with a reason" />
        <Stat icon={AlertTriangle} label="Confirmed wrong" value={String(counts.confirmed)} note="Stay held until the data is fixed" warn={counts.confirmed > 0} />
      </div>

      <Section title="Data checks" hint="Every month of statement data is checked automatically. A month with a failed check is held: its figures still show but are marked provisional and cannot be frozen in a snapshot until each check is released with a reason.">
        <div className="px-5 pb-3 flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button key={f.id} onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 rounded-lg text-xs transition-colors ${filter === f.id ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/30' : 'text-slate-400 border border-transparent hover:text-white hover:bg-slate-800'}`}>
              {f.label} <span className="ml-1 text-slate-500 tabular-nums">{counts[f.id]}</span>
            </button>
          ))}
        </div>
        {error && <p className="px-5 pb-3 text-sm text-red-300">{error}</p>}
        {!canApprove && counts.open > 0 && <p className="px-5 pb-3 text-xs text-slate-400">Releasing a check needs the "Approve data fixes" permission.</p>}
        {!shown.length ? (
          <div className="px-5 pb-5"><Empty>{filter === 'open' ? 'Nothing is held. Every check has passed or been released.' : 'Nothing here.'}</Empty></div>
        ) : (
          <div className="divide-y divide-slate-800/60 border-t border-slate-700/60">
            {shown.map(({ issue, status }) => {
              const r = byKey.get(issue.key);
              return (
                <div key={issue.key} className="px-5 py-3 flex flex-col sm:flex-row sm:items-start gap-3 hover:bg-slate-800/20 transition-colors">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-white">{KIND_LABELS[issue.kind]}</span>
                      <span className="text-xs text-slate-500 tabular-nums">{issue.month}</span>
                      <Pill tone={TONE[status]}>{STATUS_TEXT[status]}</Pill>
                    </div>
                    <p className="text-sm text-slate-400 mt-1 leading-relaxed">{issue.detail}</p>
                    {r && <p className="text-xs text-slate-500 mt-1">"{r.reason}" by {names[r.decided_by] ?? 'a team member'}, {day(r.decided_at)}</p>}
                  </div>
                  {canApprove && status !== 'notice' && (
                    <div className="flex gap-2 shrink-0">
                      {status !== 'released' && <Button tone="quiet" onClick={() => setActing({ issue, decision: 'released' })}>Release</Button>}
                      {status === 'open' && <Button tone="quiet" onClick={() => setActing({ issue, decision: 'held' })}>Confirm wrong</Button>}
                      {r && <Button tone="quiet" onClick={() => reopen(r)}>Reopen</Button>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {acting && (
        <DecisionModal issue={acting.issue} decision={acting.decision} existing={byKey.get(acting.issue.key)} onClose={() => setActing(null)}
          onSave={async (reason) => {
            await saveReview(tenantId, fundId, acting.issue.key, acting.decision, reason, byKey.get(acting.issue.key));
            setActing(null);
            onChanged(acting.decision === 'released' ? 'Check released. Its month is no longer held if nothing else is open.' : 'Recorded as wrong. The month stays held until the statement data is corrected.');
          }} />
      )}
    </div>
  );
}

function DecisionModal({ issue, decision, existing, onClose, onSave }: {
  issue: Issue; decision: Review['decision']; existing?: Review; onClose: () => void; onSave: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState(existing?.reason ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const valid = reason.trim().length >= 3;
  const save = async () => {
    setSaving(true);
    setError('');
    try { await onSave(reason.trim()); }
    catch (e) { console.error('save review failed', e); setError('Could not save the decision. Please try again.'); setSaving(false); }
  };
  return (
    <Modal title={decision === 'released' ? 'Release this check' : 'Confirm the data is wrong'} onClose={onClose}>
      <div className="rounded-lg border border-slate-700 bg-slate-900/50 px-4 py-3">
        <p className="text-sm text-white">{KIND_LABELS[issue.kind]} <span className="text-slate-500 ml-1">{issue.month}</span></p>
        <p className="text-sm text-slate-400 mt-1">{issue.detail}</p>
      </div>
      <Field label="Reason" hint={decision === 'released' ? 'Say why the figure is right, for example "Confirmed against the broker statement".' : 'Say what is wrong and what will fix it.'}>
        <textarea className={`${input} min-h-[96px]`} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {error && <p className="text-sm text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button tone="quiet" onClick={onClose}>Cancel</Button>
        <Button onClick={save} loading={saving} disabled={!valid}>{decision === 'released' ? 'Release' : 'Confirm wrong'}</Button>
      </div>
    </Modal>
  );
}
